import java.io.*;
import net.minecraft.core.*;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.phys.AABB;

// Run in an isolated 26.4 test world using the Lab tick callbacks.
class Experiment implements AutoCloseable {
  final ServerLevel w;
  int age=-1, warm=0;
  PrintWriter relay;
  final BlockPos gate=new BlockPos(8,60,8);
  Experiment(ServerLevel w,String[] args){
    this.w=w;
    w.setChunkForced(0,0,true);
  }
  void beforeTick(){
    if(age>=0)return;
    if(++warm>2000)throw new IllegalStateException();
    if(warm<15||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try(var out=new PrintWriter("motion.tsv")){
      for(int k=0;k<4;k++){
        int h=275;
        for(int x=0;x<16;x++)for(int z=0;z<16;z++){
          w.setBlock(new BlockPos(x,h-1,z),(k==3?Blocks.AIR:Blocks.STONE).defaultBlockState(),2);
          for(int y=h;y<h+12;y++)
            w.setBlock(new BlockPos(x,y,z),(k==2&&x==10?Blocks.STONE:Blocks.AIR).defaultBlockState(),2);
        }
        w.getRandom().setSeed(1234567);
        var t=new PrimedTnt(w,8.5,h+(k==1?7:0),8.5,null);
        if(k==2)t.setDeltaMovement(0.45,0.15,0.01);
        for(int i=0;i<=80;i++){
          if(i!=0)t.tick();
          var v=t.getDeltaMovement();
          out.println(k+" "+i+" "+t.getX()+" "+t.getY()+" "+t.getZ()+" "+v.x+" "+v.y+" "+v.z+" "+t.getFuse()+" "+t.getY(.0625));
        }
      }
    }catch(Exception e){throw new RuntimeException(e);}
    try(var r=new PrintWriter("blast.tsv");var o=new PrintWriter("craters.tsv")){
      var registry=net.minecraft.core.registries.BuiltInRegistries.BLOCK;
      for(var b:registry)r.println(registry.getKey(b)+" "+b.getExplosionResistance()+" "+b.defaultBlockState().getFluidState().getExplosionResistance());
      System.out.println(w.getRandom().getClass());
      for(int k=0;k<10;k++){
        var p=new BlockPos(8,80+18*k,8);
        for(int x=-7;x<=7;x++)for(int y=-7;y<=4;y++)for(int z=-7;z<=7;z++){
          var b=y<0?(k==0?Blocks.STONE:k==2?Blocks.GLASS:Blocks.DIRT):Blocks.AIR;
          if(k==3&&x==1&&y>=-5)b=Blocks.OBSIDIAN;
          if(k==4&&y==0&&x==0&&z==0)b=Blocks.WATER;
          if(k==5&&y==0&&x==1&&z==0)b=Blocks.TNT;
          if(k==6&&x==1&&y<1)b=Blocks.WATER;
          if(k==7&&y<0)b=(x+z+y)%2==0?Blocks.STONE:Blocks.GLASS;
          if(k==8&&y==0&&x==0&&z==0)b=Blocks.OAK_SLAB;
          if(k==9&&y==0&&z==0&&Math.abs(x)==1)b=Blocks.TNT;
          var s=b.defaultBlockState();
          if(b==Blocks.OAK_SLAB)s=s.setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.WATERLOGGED,true);
          w.setBlock(p.offset(x,y,z),s,2);
        }
        var seed=11456+k;
        var center=new Vec3(8.5,p.getY()+0.06125,8.5);
        var e=new ServerExplosion(w,null,null,null,center,4.0f,false,Explosion.BlockInteraction.DESTROY);
        w.getRandom().setSeed(seed);
        e.explode();
        o.print(k+" "+seed+" ");
        for(int x=-7;x<=7;x++)for(int y=-7;y<=0;y++)for(int z=-7;z<=7;z++){
          if(y==0&&!(k==5&&x==1&&z==0||k==9&&Math.abs(x)==1&&z==0||k==8&&x==0&&z==0))continue;
          if(w.getBlockState(p.offset(x,y,z)).isAir())o.print(x+","+y+","+z+" ");
        }
        for(var t:w.getEntitiesOfClass(PrimedTnt.class,new AABB(p).inflate(6)))o.print("tnt="+(t.blockPosition().getX()-8)+","+t.getFuse()+" ");
        o.println();
      }
    }catch(Exception e){throw new RuntimeException(e);}
    try{
      relay=new PrintWriter("relay.tsv");
      for(int x=-6;x<=6;x++)for(int z=-6;z<=6;z++){
        w.setBlock(gate.offset(x,-1,z),Blocks.OBSIDIAN.defaultBlockState(),2);
        for(int y=0;y<=5;y++)w.setBlock(gate.offset(x,y,z),Blocks.AIR.defaultBlockState(),2);
      }
      for(int x=0;x<=3;x++)w.setBlockAndUpdate(gate.offset(x,0,-2),Blocks.OBSIDIAN.defaultBlockState());
      w.setBlockAndUpdate(gate.offset(3,0,-1),Blocks.OBSIDIAN.defaultBlockState());
      w.setBlockAndUpdate(gate.offset(2,0,0),Blocks.REDSTONE_BLOCK.defaultBlockState());
      w.setBlockAndUpdate(gate.offset(3,0,0),Blocks.REDSTONE_LAMP.defaultBlockState().setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.LIT,true));
      w.setBlockAndUpdate(gate.offset(1,0,-1),Blocks.GLASS.defaultBlockState());
      w.setBlockAndUpdate(gate.offset(2,0,-1),Blocks.WATER.defaultBlockState());
    }catch(Exception e){throw new RuntimeException(e);}
  }
  void fire(){
      w.getRandom().setSeed(0);
      var t=new PrimedTnt(w,8.5,60,8.5,null);
      t.setDeltaMovement(0,0,0);
      t.setFuse(1);
      t.tick();
  }
  void sample(){
    var lamp=w.getBlockState(gate.offset(3,0,0));
    var wet=w.getBlockState(gate.offset(1,0,-1));
    relay.println((age-6)+" "+w.getBlockState(gate.offset(2,0,0)).isAir()+" "+
      (lamp.isAir()?"air":lamp.getValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.LIT))+" "+
      (wet.is(Blocks.WATER)?wet.getValue(LiquidBlock.LEVEL):-1));
  }
  boolean step(){if(age<0)return false;age++;if(age==6)fire();if(age>=6)sample();return age>=16;}
  boolean clockDuringTrial(){return false;}
  public void close(){relay.close();System.out.println("MEASURED "+age);}
}
