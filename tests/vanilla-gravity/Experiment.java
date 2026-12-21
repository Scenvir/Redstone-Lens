import java.io.*;
import net.minecraft.core.*;
import net.minecraft.server.level.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.phys.Vec3;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.phys.AABB;

// Run in an isolated Java test world using the Lab tick callbacks.
class Experiment implements AutoCloseable {
  final ServerLevel w;
  int age=-1, warm=0;
  PrintWriter relay;
  Experiment(ServerLevel w,String[] args){
    this.w=w; w.setChunkForced(0,0,true);
  }
  BlockPos p(int i){return new BlockPos(3+4*(i%3),95+18*(i/3),8);}
  void set(BlockPos q, Block b){w.setBlockAndUpdate(q,b.defaultBlockState());}
  void beforeTick(){
    if(age>=0)return;
    if(++warm>2000)throw new IllegalStateException();
    if(warm<15||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try(var out=new PrintWriter("shock.tsv")){
      relay=new PrintWriter("gravity.tsv");
      for(int k=0;k<11;k++){
        var q=new BlockPos(4,180,8);
        for(int x=-1;x<=10;x++)for(int y=-1;y<6;y++)for(int z=-2;z<=2;z++)w.setBlock(q.offset(x,y,z),Blocks.AIR.defaultBlockState(),2);
        if(k==2)set(q.east(2),Blocks.GLASS);
        if(k==3)set(q.east(2),Blocks.OAK_SLAB);
        if(k==4)set(q.east(2),Blocks.WATER);
        if(k==5)set(q.east(2),Blocks.OBSIDIAN);
        if(k==6)set(q.east(2),Blocks.IRON_BARS);
        if(k==7)set(q.east(2),Blocks.STONE);
        var center=new Vec3(4.5,180+(k==3?.25:.06125),8.5);
        double x=k==0?5.5:k==8?12.5:k==9?13.5:8.5;
        double y=k==1?182:k==7?181.5:180;
        double z=k==5?9.5:8.5;
        var t=new PrimedTnt(w,x,y,z,null);
        t.setDeltaMovement(.125,.03125,-.125);
        w.addFreshEntity(t);
        if(k==10)set(q,Blocks.WATER);
        var explosion=new ServerExplosion(w,null,null,null,center,4f,false,Explosion.BlockInteraction.KEEP);
        explosion.explode();
        var v=t.getDeltaMovement();
        out.println(k+" "+x+" "+y+" "+z+" "+v.x+" "+v.y+" "+v.z);
        t.discard();
      }
      try(var c=new PrintWriter("cannon.tsv")){
        for(int mode=0;mode<3;mode++){
          int y=220;
          for(int x=0;x<=15;x++)for(int h=-1;h<8;h++)for(int z=5;z<=11;z++)
            w.setBlock(new BlockPos(x,y+h,z),(h<0?Blocks.OBSIDIAN:Blocks.AIR).defaultBlockState(),2);
          var origin=new BlockPos(4,y,8);
          if(mode==1)w.setBlock(origin,Blocks.WATER.defaultBlockState(),2);
          if(mode==2)set(origin.east(2),Blocks.OAK_SLAB);
          var shot=new PrimedTnt(w,8.5,y+1,8.5,null);
          shot.setDeltaMovement(0,0,0); shot.setFuse(40); w.addFreshEntity(shot);
          var sand=net.minecraft.world.entity.item.FallingBlockEntity.fall(w,origin.offset(2,2,1),Blocks.SAND.defaultBlockState());
          var drop=new net.minecraft.world.entity.item.ItemEntity(w,6.5,y+.25,7.5,new net.minecraft.world.item.ItemStack(net.minecraft.world.item.Items.DIRT));
          drop.setDeltaMovement(0,0,0);w.addFreshEntity(drop);
          var driver=new PrimedTnt(w,4.5,y,8.5,null);
          driver.setDeltaMovement(0,0,0); driver.setFuse(1);
          w.getRandom().setSeed(920);
          driver.tick();
          for(int t=0;t<=10;t++){
            var v=shot.getDeltaMovement();var f=sand.getDeltaMovement();
            c.println(mode+" "+t+" "+shot.getX()+" "+shot.getY()+" "+shot.getZ()+" "+v.x+" "+v.y+" "+v.z+" "+shot.getFuse()+" "+sand.getX()+" "+sand.getY()+" "+sand.getZ()+" "+f.x+" "+f.y+" "+f.z+" "+drop.isRemoved());
            shot.tick(); sand.tick();
          }
          shot.discard();sand.discard();drop.discard();
        }
      }
      for(int k=0;k<9;k++){
        var q=p(k);
        for(int y=0;y<=10;y++)set(q.above(y),Blocks.AIR);
        set(q.below(),k==2?Blocks.OAK_SLAB:Blocks.STONE);
        if(k==1)set(q,Blocks.TORCH);
        if(k==3||k==4)set(q,Blocks.WATER);
        if(k==5)set(q,Blocks.RAIL);
        if(k==6)set(q,Blocks.REDSTONE_WIRE);
        set(q.above(4),Blocks.STONE);
        set(q.above(5),k==4?Blocks.WHITE_CONCRETE_POWDER:k==7?Blocks.GRAVEL:Blocks.SAND);
        if(k==8)set(q.above(6),Blocks.RED_SAND);
      }
    }catch(Exception e){throw new RuntimeException(e);}
  }
  boolean step(){
    if(age<0)return false;
    if(++age==8)for(int k=0;k<9;k++)set(p(k).above(4),Blocks.AIR);
    if(age>=8)for(int k=0;k<9;k++){
      var q=p(k);
      relay.print(k+" "+(age-8)+" "+w.getBlockState(q).getBlock()+" "+w.getBlockState(q.above()).getBlock()+" "+w.getBlockState(q.above(5)).getBlock());
      for(var b:w.getEntitiesOfClass(net.minecraft.world.entity.item.FallingBlockEntity.class,new AABB(q).inflate(.2,10,.2)))
        relay.print(" "+b.getY()+" "+b.getDeltaMovement().y);
      for(var b:w.getEntitiesOfClass(net.minecraft.world.entity.item.ItemEntity.class,new AABB(q).inflate(1.4)))relay.print(" "+b.getItem());
      relay.println();
    }
    return age>=32;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){relay.close();System.out.println("MEASURED "+age);}
}
