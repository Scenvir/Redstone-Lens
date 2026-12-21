import java.io.*;
import net.minecraft.core.*;
import net.minecraft.server.level.*;
import net.minecraft.world.entity.*;
import net.minecraft.world.entity.item.PrimedTnt;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;

class Experiment implements AutoCloseable {
  final ServerLevel w;
  int warm;
  boolean done;
  Experiment(ServerLevel world,String[] args) {
    w=world;
    for(int x=0;x<4;x++){w.setChunkForced(x,0,true);w.getChunk(x,0);}
  }
  void set(int x,int y,int z, Block b) {
    w.setBlock(new BlockPos(x,y,z),b.defaultBlockState(),Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
  }
  void row(PrintWriter out, int k, int t, Entity e) {
    var v=e.getDeltaMovement();
    out.println(k+" "+t+" "+e.getX()+" "+e.getY()+" "+e.getZ()+" "+v.x+" "+v.y+" "+v.z+" "+e.isRemoved());
  }
  void beforeTick() {
    if (++warm>800)throw new IllegalStateException();
    if (warm<30||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    try(var out=new PrintWriter("pearl.tsv");var plates=new PrintWriter("plate.tsv")){
      for(int x=0;x<44;x++)for(int z=1;z<=14;z++) set(x,199,z,Blocks.OBSIDIAN);
      for(int k=0;k<24;k++){
        for(int x=0;x<44;x++)for(int y=200;y<=214;y++)for(int z=1;z<=14;z++)
          set(x,y,z,x==30?Blocks.OBSIDIAN:Blocks.AIR);
        set(4,199,8,Blocks.OBSIDIAN);
        if(k!=0)set(2,200,8,Blocks.WATER);
        if(k==2)set(3,200,8,Blocks.OAK_SLAB);
        if(k==3)set(3,200,8,Blocks.OBSIDIAN);
        if(k==4||k==10||k==11)set(4,200,8,Blocks.WATER);
        if(k==10)for(int x=5;x<12;x++)set(x,200,8,Blocks.WATER);
        if(k==12||k==13){
          set(4,199,8,Blocks.SOUL_SAND);
          w.setBlock(new BlockPos(4,200,8), Blocks.BUBBLE_COLUMN.defaultBlockState().setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.DRAG,false),Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
        }
        if(k==14)set(13,203,8,Blocks.GLASS_PANE);
        if(k==15)set(13,203,8,Blocks.ENDER_CHEST);
        if(k==16)set(13,203,8,Blocks.END_ROD);
        if(k==17)set(13,203,8,Blocks.FLOWER_POT);
        if(k==18)set(13,203,8,Blocks.POWDER_SNOW);
        if(k>=19){
          // Static pearl inlet. Drop through powder snow and a pressure plate toward an end rod.
          var dir=k==23?Direction.NORTH:Direction.DOWN;
          w.setBlock(new BlockPos(4,200,8),Blocks.END_ROD.defaultBlockState().setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.FACING,dir),Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
          set(4,201,8,Blocks.OAK_PRESSURE_PLATE);
          if(k!=19)set(4,202,8,Blocks.POWDER_SNOW);
        }
        if(k==5)set(3,200,8,Blocks.IRON_BARS);
        Entity ball=EntityTypes.ENDER_PEARL.create(w,EntitySpawnReason.TRIGGERED);
        ball.setPos(k==21?4.76:4.5,k>=19?203.5:200+(k==9?.01:.5),8.5+(k==8?.3:0));
        ball.setDeltaMovement(0,k==22?-1.5:0,0);
        if(!w.addFreshEntity(ball))throw new IllegalStateException();
        w.getRandom().setSeed(921);
        if(k==11||k==13)ball.tick();
        int count=k>=19?0:k>=14?32:k==12?0:k==6?8:k==7?32:k==8?10:k==9?12:1;
        for(int j=0;j<count;j++){
          var driver=new PrimedTnt(w,2.5,200,8.5,null);
          driver.setDeltaMovement(0,0,0);
          driver.setFuse(1);
          driver.tick();
        }
        row(out,k,0,ball);
        for(int t=1;t<=80&&!ball.isRemoved();t++){
          ball.tick();
          row(out,k,t,ball);
          if(k>=19){
            var plate=w.getBlockState(new BlockPos(4,201,8));
            plates.println(k+" "+t+" "+plate.getValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.POWERED));
          }
        }
        if(!ball.isRemoved())ball.discard();
      }
      // Freeze block ticks and run the same entity order as the offline demo.
      for(int x=0;x<44;x++)for(int y=199;y<=214;y++)for(int z=1;z<=14;z++)set(x,y,z,Blocks.AIR);
      try(var demo=new PrintWriter("demo.tsv");var primed=new PrintWriter("primed.tsv");var series=new PrintWriter("series.tsv");var motion=new PrintWriter("motion.tsv")){
        // Repeat seed 0 with a horizontal input and with an artificial velocity reset.
        for(int trial=0;trial<130;trial++){
          int seed=trial>=128?0:trial;
          for(int x=0;x<8;x++)for(int z=0;z<=8;z++) set(x,120,z,x==4&&z==4?Blocks.SOUL_SAND:Blocks.OBSIDIAN);
          for(int y=121;y<=129;y++){
            set(1,y,4,Blocks.OBSIDIAN);set(2,y,3,Blocks.OBSIDIAN);set(2,y,5,Blocks.OBSIDIAN);
          }
          set(2,121,4,Blocks.WATER);set(3,121,4,Blocks.STONE_SLAB);
          w.setBlock(new BlockPos(4,121,4),Blocks.BUBBLE_COLUMN.defaultBlockState().setValue(net.minecraft.world.level.block.state.properties.BlockStateProperties.DRAG,false),Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
          for(int x=8;x<=54;x++)set(x,120,4,Blocks.QUARTZ_BLOCK);
          for(int y=120;y<=150;y++)for(int z=1;z<=7;z++)set(50,y,z,Blocks.TARGET);
          Entity pearl=EntityTypes.ENDER_PEARL.create(w,EntitySpawnReason.TRIGGERED);
          pearl.setPos(4.5,121.5,4.5);pearl.setDeltaMovement(trial==128?.01:0,0,0);
          if(!w.addFreshEntity(pearl))throw new IllegalStateException();
          var charges=new PrimedTnt[8];
          w.getRandom().setSeed(seed);
          for(int i=0;i<8;i++){
            var t=new PrimedTnt(w,2.5,122+i,4.5,null);
            charges[i]=t;
            if(!w.addFreshEntity(t))throw new IllegalStateException();
            if(trial==0)row(primed,i,0,t);
          }
          if(trial==0)row(demo,0,0,pearl);
          for(int age=1;age<=600 && !pearl.isRemoved();age++){
            pearl.tick();
            if(age==80){
              if(trial==129)pearl.setDeltaMovement(0,0,0);
              if(seed==0)row(motion,trial,age,pearl);
            }
            if(age<=80)for(int i=0;i<8;i++){
              charges[i].tick();
              if(trial==0&&age>=78)row(primed,i,age,charges[i]);
            }
            if(trial==0)row(demo,0,age,pearl);
            if(age==80&&trial<128)row(series,seed,age,pearl);
            if(pearl.isRemoved()||pearl.getX()>55||pearl.getX()<0||pearl.getZ()>9||pearl.getZ()<0||pearl.getY()<116||age==600){
              if(trial<128)row(series,seed,age,pearl);
              if(seed==0)row(motion,trial,age,pearl);
              break;
            }
          }
          if(!pearl.isRemoved())pearl.discard();
        }
      }
      done=true;
    }catch(Exception e){throw new RuntimeException(e);}
  }
  boolean step(){return done;}
  boolean clockDuringTrial(){return false;}
  public void close(){}
}
